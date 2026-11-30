import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadEnv } from 'vite'
import { cwd } from 'node:process'
import snapshot from '../src/data/FreshCare_GitHubPages_Mock_31tickets_with_events.json'
import type { TicketForm } from '../src/types/ticket'

const modeKeys = ['VITE_PRODUCTS_SOURCE', 'VITE_TICKET_API_MODE', 'VITE_ADMIN_AUTH_MODE', 'VITE_ADMIN_TICKETS_MODE'] as const
const form: TicketForm = {
  name: '測試', email: 'switch@example.com', phone: '', orderNumber: '', orderNumberUnavailable: true,
  productId: 'P001', quantity: 1, channel: '官網線上購買', deliveryDate: '', issueType: 'quality',
  description: '模式切換測試', photos: [], resolution: '補寄／換貨', privacyAccepted: true,
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

describe('development and production data sources', () => {
  it('keeps the effective Vite development configuration used by dev:all in API mode', () => {
    // Vitest loads test-mode .env.local values into process.env first.
    // Remove those injected overrides to resolve the development files as a fresh dev:all does.
    for (const key of modeKeys) vi.stubEnv(key, undefined)
    const env = loadEnv('development', cwd(), 'VITE_')
    for (const key of modeKeys) expect(env[key], key).toBe('api')
  })

  it.each([false, true])('routes every service correctly with PROD=%s and API configured', async (prod) => {
    vi.stubEnv('PROD', prod)
    for (const key of modeKeys) vi.stubEnv(key, 'api')
    vi.resetModules()
    const apiTicket = { ticket_id: 'API-ONLY', ticket_status: 'received', created_at: '2026-11-30T00:00:00Z', product_name: 'API 商品' }
    const order = { ...snapshot.orders[0]!, order_id: 'API-ORDER', product_name: 'API 商品' }
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
    const fetchMock = vi.fn(async (url: string) => {
      switch (url) {
        case '/api/products': return json({ success: true, count: 1, products: [{ ...snapshot.products[0]!, product_id: 'API-PRODUCT' }] })
        case '/api/demo-orders': return json({ success: true, count: 1, orders: [order] })
        case '/api/tickets': return json(apiTicket)
        case '/api/track': return json({ success: true, ticket: apiTicket })
        case '/api/admin/session/csrf':
        case '/api/admin/session/login': return json({ success: true, csrfToken: 'test-token' })
        case '/api/admin/tickets': return json({ success: true, count: 1, tickets: [apiTicket] })
        case '/api/admin/ticket-detail?ticket_id=API-ONLY': return json({ success: true, ticket: apiTicket, events: [], warnings: [] })
        default: throw new Error(`Unexpected API call: ${url}`)
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const products = await import('../src/services/productService')
    const orders = await import('../src/services/demoOrderService')
    const tickets = await import('../src/services/ticketService')
    const auth = await import('../src/services/adminAuthService')
    const admin = await import('../src/services/adminTicketService')
    const expectedMode = prod ? 'mock' : 'api'
    expect([products.productsSource, tickets.ticketSubmissionMode, auth.adminAuthMode, admin.adminTicketsMode]).toEqual(Array(4).fill(expectedMode))
    const catalog = await products.getProducts()
    const demoOrders = await orders.fetchDemoOrders()
    const submitted = await tickets.submitTicket(form)
    const lookup = await tickets.getTicketStatus(submitted.ticketNumber, form.email)
    await auth.loginAdmin({ email: 'staff@example.com', password: 'test-password' })
    const list = await admin.fetchAdminTickets()
    const detail = await admin.fetchAdminTicketDetail(list[0]!.id, list[0]!)
    const report = await admin.fetchAdminTicketsForReport()
    if (prod) {
      expect(catalog).toHaveLength(10)
      expect(demoOrders).toHaveLength(6)
      expect(submitted.source).toBe('mock')
      expect(lookup.kind).toBe('found')
      expect(list).toHaveLength(31)
      expect(detail.ticket).toEqual(list[0])
      expect(report).toEqual(list)
      expect(fetchMock).not.toHaveBeenCalled()
    } else {
      expect(catalog[0]!.id).toBe('API-PRODUCT')
      expect(demoOrders[0]!.order_id).toBe('API-ORDER')
      expect(submitted).toMatchObject({ source: 'api', ticketNumber: 'API-ONLY' })
      expect(lookup).toMatchObject({ kind: 'found', ticket: { ticketNumber: 'API-ONLY' } })
      expect(list.map(ticket => ticket.id)).toEqual(['API-ONLY'])
      expect(detail.ticket.id).toBe('API-ONLY')
      expect(report.map(ticket => ticket.id)).toEqual(['API-ONLY'])
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        '/api/products', '/api/demo-orders', '/api/tickets', '/api/track',
        '/api/admin/session/csrf', '/api/admin/session/login', '/api/admin/tickets',
        '/api/admin/ticket-detail?ticket_id=API-ONLY', '/api/admin/tickets', '/api/admin/ticket-detail?ticket_id=API-ONLY',
      ])
    }
  })
})
