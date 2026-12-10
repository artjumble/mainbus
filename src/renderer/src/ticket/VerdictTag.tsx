import { Badge } from '@mantine/core'
import type { ReactElement } from 'react'
import { VERDICT_LABEL, effectiveVerdict } from '../../../shared/criteria'
import type { Criterion } from '../../../shared/domain'
import { ROW_BADGE } from '../rowBadgeStyles'

/** Met is the success color and Not met the danger color; Partly and Not checked are neutral (orange is only for Needs you). The words carry the status. */
const COLOR: Record<'met' | 'partly' | 'not_met' | 'unchecked', string> = {
  met: 'var(--mainbus-success)',
  partly: 'var(--mainbus-text)',
  not_met: 'var(--mainbus-danger)',
  unchecked: 'var(--mainbus-text-muted)'
}

/** A criterion's verdict as a tag: Met, Partly, Not met, or Not checked when none is set. */
export function VerdictTag({ criterion }: { criterion: Pick<Criterion, 'checked' | 'verdict'> }): ReactElement {
  const verdict = effectiveVerdict(criterion) ?? 'unchecked'
  return (
    <Badge
      variant="outline"
      size="sm"
      radius="sm"
      data-verdict={verdict}
      {...ROW_BADGE}
      styles={{ root: { ...ROW_BADGE.styles.root, color: COLOR[verdict], borderColor: COLOR[verdict], background: 'transparent' }, label: ROW_BADGE.styles.label }}
    >
      {VERDICT_LABEL[verdict]}
    </Badge>
  )
}
