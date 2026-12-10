import { ActionIcon, Button, SegmentedControl, Stack, Table, Text, TextInput, Title } from '@mantine/core'
import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type { AllowRule } from '../../../shared/domain'
import { invoke } from '../api'
import { showError } from '../notify'
import { describeRule, groupAllowRules, MATCHES_LABEL, ruleKind, rulePattern } from './allowRuleTable'
import { useMarkSaved } from './SettingsSaved'

/** The commands and tools this workspace always allows: a searchable table grouped by tool, with Remove on each row. */
export function PermissionsSettings({ opened }: { opened: boolean }): ReactElement {
  const markSaved = useMarkSaved()
  const [rules, setRules] = useState<AllowRule[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'exact'>('all')

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    void invoke('allowRules.list')
      .then((list) => {
        if (!cancelled) setRules(list)
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Could not load the settings')
      })
    return () => {
      cancelled = true
    }
  }, [opened])

  async function remove(rule: AllowRule): Promise<void> {
    try {
      await invoke('allowRules.remove', rule.id)
      setRules((current) => current.filter((r) => r.id !== rule.id))
      markSaved()
    } catch (err) {
      showError(err, 'Could not remove the rule')
    }
  }

  const exactCount = rules.filter((r) => ruleKind(r) === 'exact').length
  const groups = useMemo(() => groupAllowRules(rules, query, filter === 'exact'), [rules, query, filter])

  return (
    <Stack gap="sm" component="section" aria-label="Permissions">
      <Title order={3} size="h4">
        Always allowed in this workspace
      </Title>
      {rules.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing is always allowed yet. Choose "Always allow in this workspace" on a permission request to add one.
        </Text>
      ) : (
        <>
          <TextInput
            aria-label="Search always-allowed rules"
            placeholder="Search by tool or command"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
          <SegmentedControl
            aria-label="Show"
            value={filter}
            onChange={(v) => setFilter(v === 'exact' ? 'exact' : 'all')}
            data={[
              { value: 'all', label: 'All rules' },
              { value: 'exact', label: `One-off exact commands (${exactCount})` }
            ]}
          />
          {groups.length === 0 ? (
            <Stack gap="xs" align="flex-start">
              <Text size="sm" c="dimmed">
                No rule matches.
              </Text>
              {query !== '' && (
                <Button variant="default" size="compact-sm" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              )}
            </Stack>
          ) : (
            groups.map((group) => (
              <Table key={group.toolName} withTableBorder layout="fixed" aria-label={`${group.toolName} rules`}>
                <Table.Caption style={{ captionSide: 'top', textAlign: 'start', fontWeight: 600 }}>
                  {group.toolName} · {group.rules.length}
                </Table.Caption>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Rule</Table.Th>
                    <Table.Th w={230}>Matches</Table.Th>
                    <Table.Th w={56}>
                      <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>Remove</span>
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {group.rules.map((rule) => (
                    <Table.Tr key={rule.id}>
                      <Table.Td>
                        <Text size="sm" ff="monospace" style={{ wordBreak: 'break-word' }}>
                          {rulePattern(rule)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{MATCHES_LABEL[ruleKind(rule)]}</Text>
                      </Table.Td>
                      <Table.Td>
                        <ActionIcon variant="subtle" color="gray" aria-label={`Remove ${describeRule(rule)}`} onClick={() => void remove(rule)}>
                          <span aria-hidden>×</span>
                        </ActionIcon>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            ))
          )}
        </>
      )}
    </Stack>
  )
}
