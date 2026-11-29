import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TicketForm } from '../src/types/ticket'

vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), RouterLink: { template: '<a><slot /></a>' } }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

const form: TicketForm = {
  name: '測試顧客', email: 'test@example.com', phone: '', orderNumber: 'DEMO-ORD-2026-032', orderNumberUnavailable: false,
  productId: 'P003', quantity: 1, channel: '官網線上購買', deliveryDate: '2026-11-13', issueType: 'quality', description: '測試問題描述', photos: [], resolution: '補寄／換貨', privacyAccepted: true,
}

describe.each(['api', 'mock'] as const)('track order fields (%s mode)', (mode) => {
  it.each([true, false])('shows only persisted order/date fields (provided: %s)', async (provided) => {
    vi.stubEnv('PROD', false)
    vi.stubEnv('VITE_TICKET_API_MODE', mode)
    vi.resetModules()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, ticket: {
      ticket_id: 'CS-TRACK-ORDER', product_name: '測試商品', ticket_status: 'received', created_at: '2026-11-27T08:00:00Z',
      ...(provided ? { order_id: form.orderNumber, received_date: form.deliveryDate } : {}),
    } })))
    vi.stubGlobal('fetch', fetchMock)
    const service = await import('../src/services/ticketService')
    const number = mode === 'mock'
      ? (await service.submitTicket({ ...form, ...(provided ? {} : { orderNumber: '', deliveryDate: '' }) })).ticketNumber
      : 'CS-TRACK-ORDER'
    const { default: TrackPage } = await import('../src/pages/TrackPage.vue')
    const wrapper = mount(TrackPage)
    await wrapper.get('#ticket-number').setValue(number)
    await wrapper.get('#verification-email').setValue(form.email)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const field = (label: string) => wrapper.findAll('.track-ticket-details > div').find((item) => item.get('dt').text() === label)!.get('dd').text()
    expect(field('訂單編號')).toBe(provided ? form.orderNumber : '未提供')
    expect(field('收貨日期')).toBe(provided ? new Date(form.deliveryDate).toLocaleDateString('zh-TW') : '未提供')
    if (mode === 'api') expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/track', expect.any(Object))
    else expect(fetchMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
