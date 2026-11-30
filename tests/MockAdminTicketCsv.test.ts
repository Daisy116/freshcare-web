import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import snapshot from '../src/data/FreshCare_GitHubPages_Mock_31tickets_with_events.json'
import { escapeMockCsvCell } from '../src/utils/mockAdminTicketCsv'

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (char === ',' || char === '\r')) {
      row.push(cell); cell = ''
      if (char === '\r') { rows.push(row); row = []; i++ }
    } else cell += char
  }
  row.push(cell); rows.push(row)
  return rows
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

describe('production Mock CSV', () => {
  it('matches all 20 columns and every source row against the existing 17-12 workflow', async () => {
    vi.stubEnv('PROD', true)
    vi.stubEnv('VITE_ADMIN_TICKETS_MODE', 'api')
    vi.resetModules()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { exportAdminTicketsCsv } = await import('../src/services/adminTicketService')
    const ids = snapshot.tickets.map(ticket => ticket.ticket_id).reverse()
    const blob = await exportAdminTicketsCsv(ids)
    expect(blob.type).toBe('text/csv;charset=utf-8')
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()).slice(0, 3))).toEqual([239, 187, 191])
    const actual = parseCsv((await blob.text()).replace(/^\uFEFF/, ''))
    // Execute the checked-in contract read-only, using only the supplied snapshot.
    const workflow = JSON.parse(readFileSync('n8n workflows/FreshCare - API - Export Tickets.json', 'utf8'))
    const code = workflow.nodes.find((node: { name: string }) => node.name === 'Prepare Export Data').parameters.jsCode
    const data: Record<string, unknown[]> = {
      'Get Export Tickets': snapshot.tickets, 'Get Export Contacts': snapshot.tickets, 'Get Export Events': snapshot.ticket_events,
    }
    const select = (name: string) => ({
      first: () => ({ json: { ticket_ids: ids } }),
      all: () => data[name]!.map(json => ({ json })),
    })
    const expected = new Function('$', code)(select) as Array<{ json: Record<string, string> }>
    expect(actual[0]).toEqual(Object.keys(expected[0]!.json))
    expect(actual[0]).toHaveLength(20)
    expect(actual.slice(1)).toEqual(expected.map(row => Object.values(row.json)))
    const selected = [ids[3]!, ids[0]!]
    const subset = parseCsv((await (await exportAdminTicketsCsv(selected)).text()).replace(/^\uFEFF/, ''))
    expect(subset.slice(1).map(row => row[0])).toEqual(selected)
    await expect(exportAdminTicketsCsv([])).rejects.toThrow('沒有符合篩選條件')
    await expect(exportAdminTicketsCsv(['MISSING'])).rejects.toThrow('找不到指定工單')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('escapes quotes, commas, newlines and formula prefixes', () => {
    expect(parseCsv(`${escapeMockCsvCell('中文,"引號"\r\n第二行')},${escapeMockCsvCell(null)}`)).toEqual([['中文,"引號"\r\n第二行', '']])
    for (const value of ['=SUM(A1)', '+1', '-1', '@x', ' \t=1']) {
      expect(parseCsv(escapeMockCsvCell(value))).toEqual([[`'${value}`]])
    }
  })
})
