import snapshot from '@/data/FreshCare_GitHubPages_Mock_31tickets_with_events.json'

// Keep this export contract aligned with 17-12's Prepare Export Data node.
const columns = ['工單編號', '建立時間', '訂單編號', '商品名稱', '購買數量', '購買管道', '問題類型', '顧客描述', '希望處理方式', 'AI 使用情況', 'AI 建議類別', 'AI 建議部門', 'AI 建議優先級', 'AI 分析原因', '人工最終分派部門', '工單狀態', '最終處置方式', '人工處置說明/結案原因', '處置決策時間', '結案時間']
const issueLabels = { delivery: '配送問題', quality: '商品品質／腐敗異常', quantity: '商品數量短少', modify: '訂單修改', preservation: '保存與食用諮詢', damage: '運送損傷', 'wrong-item': '商品錯誤', other: '其他問題' }
const categoryLabels = { ...issueLabels, delivery: '配送延遲', quality: '商品品質異常', quantity: '數量短少' }
const statusLabels = { received: '已受理', under_review: '審核中', assigned: '已分派', waiting_customer: '待補充資料', closed: '已結案' }
const resolutionLabels = { assigned: '確認分派', waiting_customer: '要求補件', closed: '直接結案' }
const finalTypes = { assigned: 'ticket_assigned', waiting_customer: 'supplement_requested', closed: 'ticket_closed' }

function label(value: unknown, mapping: Record<string, string>): string {
  if (value == null || value === '') return ''
  const key = String(value).trim()
  return mapping[key] ?? key
}

function formatDate(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value))
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? ''
  return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`
}

function extract(text: string, key: string, nextKey?: string): string {
  const index = text.indexOf(key)
  if (index < 0) return ''
  const remaining = text.slice(index + key.length)
  const end = nextKey ? remaining.indexOf(nextKey) : -1
  return (end >= 0 ? remaining.slice(0, end) : remaining).trim().replace(/[。；\s]+$/, '')
}

export function escapeMockCsvCell(value: unknown): string {
  const text = value == null ? '' : String(value)
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function createMockAdminTicketsCsv(ticketIds: string[]): Blob {
  const rows = [...new Set(ticketIds.map(id => id.trim()))].map(id => {
    const ticket = snapshot.tickets.find(item => item.ticket_id === id)
    if (!ticket) throw new Error(`找不到指定工單：${id}，已停止匯出`)
    const finalType = label(ticket.ticket_status, finalTypes)
    const event = snapshot.ticket_events
      .filter(item => item.ticket_id === id && item.event_type === finalType)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
    const detail = event?.event_detail ?? ''
    const actionNote = ticket.ticket_status === 'assigned' ? extract(detail, '人工審核備註：')
      : ticket.ticket_status === 'waiting_customer' ? extract(detail, '補件內容：', '人工審核備註：')
      : ticket.ticket_status === 'closed' ? extract(detail, '結案原因與處置說明：') : ''
    const usedAI = [ticket.ai_category, ticket.ai_department, ticket.ai_priority, ticket.ai_reason]
      .some(value => value != null && String(value).trim() !== '')
    return [
      ticket.ticket_id, formatDate(ticket.created_at), ticket.order_id, ticket.product_name,
      ticket.purchase_quantity, ticket.purchase_channel, label(ticket.issue_type, issueLabels),
      ticket.original_message, ticket.desired_resolution, usedAI ? '已使用 AI' : '未使用 AI',
      usedAI ? label(ticket.ai_category, categoryLabels) : '未使用 AI',
      usedAI ? ticket.ai_department : '未使用 AI',
      usedAI ? label(ticket.ai_priority, { high: '高', medium: '中', low: '低' }) : '未使用 AI',
      usedAI ? ticket.ai_reason : '未使用 AI',
      ticket.review_department || (['waiting_customer', 'closed'].includes(ticket.ticket_status) ? '不適用' : ''),
      label(ticket.ticket_status, statusLabels), label(ticket.ticket_status, resolutionLabels) === ticket.ticket_status ? '尚未完成處置' : label(ticket.ticket_status, resolutionLabels),
      actionNote, formatDate(event?.created_at), formatDate(ticket.closed_at),
    ]
  })
  return new Blob(['\uFEFF', [columns, ...rows].map(row => row.map(escapeMockCsvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
}
