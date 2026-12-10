import { Title } from '@mantine/core'
import type { ReactElement, ReactNode } from 'react'

/** A section's heading, 15 px bold (rule 13's hierarchy: title 22, sections 15). */
export function SectionTitle({ children }: { children: ReactNode }): ReactElement {
  return (
    <Title order={3} size={15} fw={700}>
      {children}
    </Title>
  )
}
