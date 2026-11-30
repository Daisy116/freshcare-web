import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import snapshot from '../src/data/FreshCare_GitHubPages_Mock_31tickets_with_events.json'
import type { TicketForm } from '../src/types/ticket'

vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: vi.fn() }) }))
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

async function production() {
  vi.stubEnv('PROD', true)
  vi.stubEnv('VITE_TICKET_API_MODE', 'api')
  vi.resetModules()
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('customer GitHub Pages snapshot', () => {
  it('loads all six orders with catalog names and source fields without calling the API', async () => {
    const fetchMock = await production()
    const { fetchDemoOrders } = await import('../src/services/demoOrderService')
    const orders = await fetchDemoOrders()
    expect(orders).toHaveLength(6)
    for (const [index, order] of orders.entries()) {
      const source = snapshot.orders[index]!
      expect(order).toMatchObject({ ...source, received_date: source.received_date?.slice(0, 10) || null })
      expect(order.product_name).toBe(snapshot.products.find(product => product.product_id === source.product_id)!.product_name)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('verifies all historical tickets and preserves new session submissions without API calls', async () => {
    const fetchMock = await production()
    const { getTicketStatus, submitTicket, ticketSubmissionMode } = await import('../src/services/ticketService')
    expect(ticketSubmissionMode).toBe('mock')
    for (const source of snapshot.tickets) {
      const result = await getTicketStatus(` ${source.ticket_id.toLowerCase()} `, ` ${source.customer_email.toUpperCase()} `)
      expect(result).toMatchObject({ kind: 'found', ticket: {
        ticketNumber: source.ticket_id, submittedAt: source.created_at, productName: source.product_name,
        customerDescription: source.original_message, timeline: [],
      } })
      expect((await getTicketStatus(source.ticket_id, 'wrong@example.com')).kind).toBe('verification-failed')
    }
    expect((await getTicketStatus('MISSING', snapshot.tickets[0]!.customer_email)).kind).toBe('not-found')
    const form: TicketForm = {
      name: '測試', email: 'session@example.com', phone: '', orderNumber: 'SESSION-ORDER', orderNumberUnavailable: false,
      productId: 'P001', quantity: 1, channel: '官網線上購買', deliveryDate: '2026-11-20',
      issueType: 'quality', description: '測試本次工作階段的新工單', photos: [], resolution: '補寄／換貨', privacyAccepted: true,
    }
    const submitted = await submitTicket(form)
    expect(await getTicketStatus(submitted.ticketNumber, 'SESSION@example.com')).toMatchObject({
      kind: 'found', ticket: { ticketNumber: submitted.ticketNumber, status: '已受理', orderNumber: 'SESSION-ORDER' },
    })
    expect((await getTicketStatus(submitted.ticketNumber, 'wrong@example.com')).kind).toBe('verification-failed')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows valid examples and customer details without any event timeline', async () => {
    const fetchMock = await production()
    const { default: TrackPage } = await import('../src/pages/TrackPage.vue')
    const { getTicketStatus } = await import('../src/services/ticketService')
    const wrapper = mount(TrackPage)
    for (const source of snapshot.tickets.slice(0, 3)) {
      expect(wrapper.get('.track-help').text()).toContain(`${source.ticket_id} / ${source.customer_email}`)
      expect((await getTicketStatus(source.ticket_id, source.customer_email)).kind).toBe('found')
    }
    const source = snapshot.tickets[0]!
    await wrapper.get('#ticket-number').setValue(source.ticket_id)
    await wrapper.get('#verification-email').setValue(source.customer_email)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.track-result').text()).toContain(source.product_name)
    expect(wrapper.text()).toContain(source.original_message)
    expect(wrapper.find('.customer-history').exists()).toBe(false)
    expect(wrapper.find('.status-timeline').exists()).toBe(false)
    for (const event of source.events) expect(wrapper.text()).not.toContain(event.description)
    expect(fetchMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
