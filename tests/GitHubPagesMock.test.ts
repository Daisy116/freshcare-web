import { afterEach, describe, expect, it, vi } from 'vitest'
import snapshot from '../src/data/FreshCare_GitHubPages_Mock_31tickets_with_events.json'
import { calculateAdminTicketStatistics, createAdminStatisticsWorkbook } from '../src/utils/adminTicketStatistics'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

describe('GitHub Pages snapshot', () => {
  it('shares all source tickets and events across list, detail, reports and Excel without API calls', async () => {
    vi.stubEnv('PROD', true)
    vi.stubEnv('VITE_ADMIN_TICKETS_MODE', 'api')
    vi.resetModules()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const service = await import('../src/services/adminTicketService')
    const list = await service.fetchAdminTickets()
    const report = await service.fetchAdminTicketsForReport()
    expect(service.adminTicketsMode).toBe('mock')
    expect(list).toEqual(service.mockAdminTickets)
    expect(report).toEqual(list)
    expect(list).toHaveLength(31)
    expect(new Set(list.map((ticket) => ticket.id)).size).toBe(31)
    for (const ticket of list) {
      const source = snapshot.tickets.find((item) => item.ticket_id === ticket.id)!
      const detail = await service.fetchAdminTicketDetail(ticket.id, list[0]!)
      expect(detail.ticket).toEqual(ticket)
      expect(ticket.status).toBe(source.ticket_status)
      expect(ticket.customerName).toBe(source.customer_name)
      expect(ticket.email).toBe(source.customer_email)
      expect(ticket.phone).toBe('')
      expect(ticket.orderNumber).toBe(source.order_id ?? '')
      expect(ticket.reviewDepartment ?? '').toBe(source.review_department?.trim() ?? '')
      expect(ticket.events).toEqual(source.events.map(({ id, title, description, timestamp, complete }) => ({ id, title, description, timestamp, complete })))
    }
    expect(list.reduce((count, ticket) => count + ticket.events.length, 0)).toBe(118)
    const stats = calculateAdminTicketStatistics(report)
    expect(stats.statusCounts.map(({ count }) => count)).toEqual([5, 1, 17, 5, 3])
    expect(stats.otherStatusCount).toBe(0)
    expect(stats.total).toBe(31)
    const workbook = await createAdminStatisticsWorkbook(report)
    expect(workbook.getWorksheet('營運總覽')!.getCell('A7').result).toBe(31)
    expect([7, 8, 9, 10, 11].map((row) => workbook.getWorksheet('工單狀態分析')!.getCell(`B${row}`).value)).toEqual([5, 1, 17, 5, 3])
    expect(workbook.getWorksheet('AI 輔助成效')!.getCell('C8').result).toBe(stats.comparableRecommendations)
    // Callers cannot mutate the shared snapshot through returned records.
    list[0]!.events.length = 0
    expect(await service.fetchAdminTicketsForReport()).toEqual(report)
    await expect(service.fetchAdminTicketDetail('MISSING', report[0]!)).rejects.toBeInstanceOf(service.AdminTicketDetailNotFoundError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
