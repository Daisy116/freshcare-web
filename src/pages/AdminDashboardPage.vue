<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AdminFilterDropdown from '@/components/AdminFilterDropdown.vue'
import AdminSidebar from '@/components/AdminSidebar.vue'
import AdminTicketDetails from '@/components/AdminTicketDetails.vue'
import AdminTicketQueue from '@/components/AdminTicketQueue.vue'
import { logoutAdmin } from '@/services/adminAuthService'
import AdminFlowGuideModal from '@/components/AdminFlowGuideModal.vue'
import {
  AdminTicketDetailNotFoundError,
  assignAdminTicket,
  adminTicketsMode,
  calculateAdminTicketKpis,
  closeAdminTicket,
  exportAdminTicketsCsv,
  fetchAdminTicketDetail,
  fetchAdminTickets,
  filterAdminTickets,
  mockAdminTickets,
  requestAdminTicketSupplement,
  startAdminTicketReview,
} from '@/services/adminTicketService'
import type { AdminTicket, AdminTicketDetailStatus, AdminTicketPriority, AdminTicketStatus, AdminTicketStatusGroup } from '@/types/adminTicket'
import { getIssueTypeLabel } from '@/utils/ticketIssueType'
import { getTicketStatusLabel } from '@/utils/ticketStatus'
import { downloadAdminTicketsCsv, getAdminTicketsCsvFilename } from '@/utils/adminTicketCsv'

const router = useRouter()
const search = ref('')
const statusFilter = ref<AdminTicketStatus | AdminTicketStatusGroup | ''>('')
const issueFilter = ref('')
const priorityFilter = ref<AdminTicketPriority | ''>('')
const dateFrom = ref('')
const dateTo = ref('')
const tickets = ref<AdminTicket[]>(adminTicketsMode === 'mock' ? mockAdminTickets : [])
const selectedTicketId = ref<string | null>(tickets.value[0]?.id ?? null)
const ticketDetail = ref<AdminTicket | null>(null)
const detailStatus = ref<AdminTicketDetailStatus>('idle')
const detailError = ref('')
const detailWarnings = ref<string[]>([])
const reviewLoading = ref(false)
const reviewError = ref('')
const assignLoading = ref(false)
const assignError = ref('')
const assignSuccess = ref('')
const supplementLoading = ref(false)
const supplementError = ref('')
const supplementSuccess = ref('')
const closeLoading = ref(false)
const closeError = ref('')
const closeSuccess = ref('')
const preserveSelectedTicketId = ref<string | null>(null)
const sidebarOpen = ref(false)
const sidebarCollapsed = ref(true)
const loadStatus = ref<'loading' | 'ready' | 'error'>(adminTicketsMode === 'api' ? 'loading' : 'ready')
const loadError = ref('')
const showFlowGuide = ref(false)
const selectedKpi = ref<'pending' | 'completed' | 'total' | 'completionRate' | ''>('total')
const updatingFiltersFromKpi = ref(false)
const exportingCsv = ref(false)
const exportError = ref('')

const visibleTickets = computed(() => filterAdminTickets(tickets.value, {
  search: search.value,
  status: statusFilter.value,
  issueType: issueFilter.value,
  priority: priorityFilter.value,
  dateFrom: dateFrom.value,
  dateTo: dateTo.value,
}))
const kpis = computed(() => calculateAdminTicketKpis(tickets.value))
const selectedTicket = computed(() => adminTicketsMode === 'mock'
  ? tickets.value.find((ticket) => ticket.id === selectedTicketId.value) ?? null
  : ticketDetail.value)
const issueTypes = computed(() => [...new Set(tickets.value.map((ticket) => ticket.issueType).filter(Boolean))])
const issueFilterOptions = computed(() => [
  { value: '', label: '全部問題類型' },
  ...issueTypes.value.map((issue) => ({ value: issue, label: getIssueTypeLabel(issue) })),
])
const hasFilters = computed(() => Boolean(search.value || statusFilter.value || issueFilter.value || priorityFilter.value || dateFrom.value || dateTo.value))
const statusFilterLabel = computed(() => statusFilter.value === 'pending-group'
  ? '待處理工單'
  : statusFilter.value === 'completed-group'
    ? '已完成處理工單'
    : undefined)
const statusFilterOptions = [
  { value: '', label: '全部狀態' },
  { value: 'received', label: '已受理' },
  { value: 'under_review', label: '審核中' },
  { value: 'assigned', label: '已分派' },
  { value: 'processing', label: '處理中' },
  { value: 'waiting_customer', label: '待補充資料' },
  { value: 'closed', label: '已結案' },
]
const priorityFilterOptions = [
  { value: '', label: '全部優先級' },
  { value: 'high', label: '優先級：高' },
  { value: 'medium', label: '優先級：中' },
  { value: 'low', label: '優先級：低' },
]
const reviewPollIntervalMs = 2_000
const reviewTimeoutMs = 60_000

function applyKpiFilter(filter: AdminTicketStatusGroup | '', kpi: typeof selectedKpi.value) {
  updatingFiltersFromKpi.value = true
  search.value = ''
  issueFilter.value = ''
  priorityFilter.value = ''
  dateFrom.value = ''
  dateTo.value = ''
  statusFilter.value = filter
  selectedKpi.value = kpi
  updatingFiltersFromKpi.value = false
}

watch(
  [search, statusFilter, issueFilter, priorityFilter, dateFrom, dateTo],
  () => {
    if (!updatingFiltersFromKpi.value) selectedKpi.value = ''
  },
  { flush: 'sync' },
)

watch(visibleTickets, (visible) => {
  if (!visible.some((ticket) => ticket.id === selectedTicketId.value)) {
    if (preserveSelectedTicketId.value === selectedTicketId.value
      && tickets.value.some((ticket) => ticket.id === preserveSelectedTicketId.value)) return
    selectedTicketId.value = visible[0]?.id ?? null
  }
})

let detailController: AbortController | null = null
let reviewController: AbortController | null = null

function cancelReviewPolling() {
  reviewController?.abort()
  reviewController = null
  reviewLoading.value = false
}

async function loadTicketDetail(ticketId: string, fallback: AdminTicket) {
  detailController?.abort()
  const controller = new AbortController()
  detailController = controller
  ticketDetail.value = null
  detailWarnings.value = []
  detailError.value = ''
  reviewError.value = ''
  detailStatus.value = 'loading'
  try {
    const detail = await fetchAdminTicketDetail(ticketId, fallback, controller.signal)
    if (controller.signal.aborted || detailController !== controller) return
    ticketDetail.value = detail.ticket
    detailWarnings.value = detail.warnings
    detailStatus.value = 'ready'
  } catch (cause) {
    if (controller.signal.aborted || detailController !== controller) return
    if (cause instanceof AdminTicketDetailNotFoundError) {
      detailStatus.value = 'not-found'
    } else {
      detailError.value = cause instanceof Error ? cause.message : '讀取工單詳情時發生錯誤，請稍後重試。'
      detailStatus.value = 'error'
    }
  }
}

watch(
  () => selectedTicketId.value,
  (ticketId) => {
    if (adminTicketsMode !== 'api') return
    cancelReviewPolling()
    detailController?.abort()
    detailController = null
    assignError.value = ''
    assignSuccess.value = ''
    supplementError.value = ''
    supplementSuccess.value = ''
    closeError.value = ''
    closeSuccess.value = ''
    ticketDetail.value = null
    detailWarnings.value = []
    detailError.value = ''
    const fallback = tickets.value.find((ticket) => ticket.id === ticketId)
    if (!ticketId || !fallback) {
      detailStatus.value = 'idle'
      return
    }
    void loadTicketDetail(ticketId, fallback)
  },
)

async function loadTickets(): Promise<AdminTicket[] | null> {
  if (adminTicketsMode === 'mock') return null
  loadStatus.value = 'loading'
  loadError.value = ''
  const selectedTicketIdBeforeRefresh = selectedTicketId.value
  try {
    tickets.value = await fetchAdminTickets()
    loadStatus.value = 'ready'
    await nextTick()
    if (selectedTicketIdBeforeRefresh && selectedTicketId.value === selectedTicketIdBeforeRefresh) {
      const fallback = tickets.value.find((ticket) => ticket.id === selectedTicketIdBeforeRefresh)
      if (fallback) await loadTicketDetail(selectedTicketIdBeforeRefresh, fallback)
    }
    return tickets.value
  } catch (cause) {
    loadError.value = cause instanceof Error ? cause.message : '讀取工單時發生錯誤，請稍後重試。'
    loadStatus.value = 'error'
    return null
  }
}

onMounted(() => { void loadTickets() })

onBeforeUnmount(() => {
  detailController?.abort()
  cancelReviewPolling()
})

function retrySelectedDetail() {
  const fallback = tickets.value.find((ticket) => ticket.id === selectedTicketId.value)
  if (selectedTicketId.value && fallback) void loadTicketDetail(selectedTicketId.value, fallback)
}

async function beginTicketReview() {
  const ticketId = selectedTicketId.value
  const ticket = tickets.value.find((item) => item.id === ticketId)
  if (!ticketId || ticket?.status !== 'received' || reviewLoading.value) return
  if (adminTicketsMode !== 'api') {
    reviewError.value = 'Mock 模式不會呼叫審核 API，也不會修改展示資料。'
    return
  }

  const controller = new AbortController()
  reviewController = controller
  reviewLoading.value = true
  reviewError.value = ''
  let timedOut = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const isCurrentReview = () => reviewController === controller && !controller.signal.aborted
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(new Error('AI 分析逾時（已等待 60 秒），請稍後重試。'))
    }, reviewTimeoutMs)
  })

  try {
    const reviewProcess = async () => {
      await startAdminTicketReview(ticketId)
      const deadline = Date.now() + reviewTimeoutMs

      while (isCurrentReview()) {
        const delay = Math.min(reviewPollIntervalMs, deadline - Date.now())
        if (delay <= 0) throw new Error('AI 分析逾時（已等待 60 秒），請稍後重試。')
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            clearTimeout(pollTimer)
            controller.signal.removeEventListener('abort', onAbort)
            reject(new Error('AI 分析輪詢已取消。'))
          }
          const pollTimer = setTimeout(() => {
            controller.signal.removeEventListener('abort', onAbort)
            resolve()
          }, delay)
          controller.signal.addEventListener('abort', onAbort, { once: true })
        })
        if (!isCurrentReview()) return

        const fallback = tickets.value.find((item) => item.id === ticketId)
        if (!fallback) throw new Error('工單已不在目前列表中，無法繼續 AI 分析。')
        const detail = await fetchAdminTicketDetail(ticketId, fallback, controller.signal)
        if (!isCurrentReview()) return
        const suggestion = detail.ticket.aiSuggestion
        if (suggestion?.category.trim() && suggestion.department.trim()
          && suggestion.priority && suggestion.reason?.trim()) {
          ticketDetail.value = detail.ticket
          detailWarnings.value = detail.warnings
          detailStatus.value = 'ready'
          if (timeoutId) clearTimeout(timeoutId)

          preserveSelectedTicketId.value = ticketId
          const refreshedTickets = await loadTickets()
          if (!isCurrentReview()) return
          if (!refreshedTickets) {
            reviewError.value = `AI 分析已完成，但重新載入工單列表失敗：${loadError.value}`
          } else {
            const refreshedTicket = refreshedTickets.find((item) => item.id === ticketId)
            if (!refreshedTicket) {
              reviewError.value = 'AI 分析已完成，但最新工單列表中找不到此工單。'
            } else if (refreshedTicket.status !== 'under_review') {
              reviewError.value = `AI 分析已完成，但最新狀態為「${getTicketStatusLabel(refreshedTicket.status)}」，尚未確認為審核中。`
            }
          }
          return
        }
      }
    }
    await Promise.race([reviewProcess(), timeout])
  } catch (cause) {
    if (reviewController === controller) {
      reviewError.value = timedOut
        ? 'AI 分析逾時（已等待 60 秒），請稍後重試。'
        : cause instanceof Error ? cause.message : 'AI 分析時發生錯誤，請稍後重試。'
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    if (reviewController === controller) {
      await nextTick()
      preserveSelectedTicketId.value = null
      reviewController = null
      reviewLoading.value = false
    }
  }
}

async function assignSelectedTicket(payload: {
  ticketId: string
  reviewDepartment: string
  reviewNote: string
}) {
  if (assignLoading.value) return
  const ticketId = selectedTicketId.value
  const ticket = tickets.value.find((item) => item.id === ticketId)
  if (!ticketId || payload.ticketId !== ticketId || !ticket
    || !['received', 'under_review'].includes(ticket.status)) {
    assignError.value = '目前選取的工單狀態不可進行分派，請重新載入工單資料。'
    return
  }
  if (adminTicketsMode !== 'api') {
    assignError.value = 'Mock 模式不會呼叫分派 API，也不會修改展示資料。'
    return
  }

  assignLoading.value = true
  assignError.value = ''
  assignSuccess.value = ''
  preserveSelectedTicketId.value = ticketId
  try {
    await assignAdminTicket(ticketId, payload.reviewDepartment, payload.reviewNote)
    const refreshedTickets = await loadTickets()
    if (!refreshedTickets) {
      throw new Error(`分派 API 已成功，但重新載入工單列表失敗：${loadError.value}`)
    }
    if (!refreshedTickets.some((item) => item.id === ticketId)) {
      throw new Error('分派 API 已成功，但最新工單列表中找不到此工單。')
    }
    if (detailStatus.value !== 'ready' || ticketDetail.value?.id !== ticketId) {
      throw new Error(`分派 API 已成功，但重新載入工單詳情或處理歷程失敗：${detailError.value || '請稍後重新整理。'}`)
    }
    assignSuccess.value = '工單已成功分派，最新工單詳情與處理歷程已載入。'
  } catch (cause) {
    assignError.value = cause instanceof Error ? cause.message : '工單分派時發生錯誤，請稍後重試。'
  } finally {
    preserveSelectedTicketId.value = null
    assignLoading.value = false
  }
}

async function requestTicketSupplement(payload: {
  ticketId: string
  supplementRequest: string
  reviewNote: string
}) {
  if (assignLoading.value || supplementLoading.value) return
  const ticketId = selectedTicketId.value
  const ticket = tickets.value.find((item) => item.id === ticketId)
  if (!ticketId || payload.ticketId !== ticketId || !ticket
    || !['received', 'under_review'].includes(ticket.status)) {
    supplementError.value = '目前選取的工單狀態不可要求補件，請重新載入工單資料。'
    return
  }
  if (!payload.supplementRequest.trim()) {
    supplementError.value = '請填寫要求顧客補充的內容。'
    return
  }
  if (adminTicketsMode !== 'api') {
    supplementError.value = 'Mock 模式不會呼叫補件 API，也不會修改展示工單。'
    return
  }

  supplementLoading.value = true
  supplementError.value = ''
  supplementSuccess.value = ''
  assignError.value = ''
  assignSuccess.value = ''
  preserveSelectedTicketId.value = ticketId
  try {
    await requestAdminTicketSupplement(ticketId, payload.supplementRequest, payload.reviewNote)
    const refreshedTickets = await loadTickets()
    if (!refreshedTickets) {
      throw new Error(`補件 API 已成功，但重新載入工單列表失敗：${loadError.value}`)
    }
    const refreshedTicket = refreshedTickets.find((item) => item.id === ticketId)
    if (!refreshedTicket) {
      throw new Error('補件 API 已成功，但最新工單列表中找不到此工單。')
    }
    if (refreshedTicket.status !== 'waiting_customer') {
      throw new Error(`補件 API 已成功，但最新工單狀態為「${getTicketStatusLabel(refreshedTicket.status)}」，尚未確認為待補充資料。`)
    }
    if (detailStatus.value !== 'ready' || ticketDetail.value?.id !== ticketId
      || ticketDetail.value.status !== 'waiting_customer') {
      throw new Error(`補件 API 已成功，但重新載入待補充資料狀態或處理歷程失敗：${detailError.value || '請稍後重試。'}`)
    }
    supplementSuccess.value = '已要求顧客補件，工單狀態已更新為待補充資料。'
  } catch (cause) {
    supplementError.value = cause instanceof Error ? cause.message : '要求補件時發生錯誤，請稍後重試。'
  } finally {
    preserveSelectedTicketId.value = null
    supplementLoading.value = false
  }
}

async function closeSelectedTicket(payload: { ticketId: string; reviewNote: string }) {
  if (assignLoading.value || supplementLoading.value || closeLoading.value) return
  const ticketId = selectedTicketId.value
  const ticket = tickets.value.find((item) => item.id === ticketId)
  if (!ticketId || payload.ticketId !== ticketId || !ticket
    || !['received', 'under_review'].includes(ticket.status)) {
    closeError.value = '目前選取的工單狀態不可直接結案，請重新載入工單資料。'
    return
  }
  if (!payload.reviewNote.trim()) {
    closeError.value = '直接結案前請填寫審核意見與處置說明。'
    return
  }
  if (adminTicketsMode !== 'api') {
    closeError.value = 'Mock 模式不會呼叫結案 API，也不會修改展示工單。'
    return
  }

  closeLoading.value = true
  closeError.value = ''
  closeSuccess.value = ''
  assignError.value = ''
  assignSuccess.value = ''
  supplementError.value = ''
  supplementSuccess.value = ''
  preserveSelectedTicketId.value = ticketId
  try {
    await closeAdminTicket(ticketId, payload.reviewNote)
    const refreshedTickets = await loadTickets()
    if (!refreshedTickets) {
      throw new Error(`結案 API 已成功，但重新載入工單列表失敗：${loadError.value}`)
    }
    const refreshedTicket = refreshedTickets.find((item) => item.id === ticketId)
    if (!refreshedTicket) {
      throw new Error('結案 API 已成功，但最新工單列表中找不到此工單。')
    }
    if (refreshedTicket.status !== 'closed') {
      throw new Error(`結案 API 已成功，但最新工單狀態為「${getTicketStatusLabel(refreshedTicket.status)}」，尚未確認為已結案。`)
    }
    if (detailStatus.value !== 'ready' || ticketDetail.value?.id !== ticketId
      || ticketDetail.value.status !== 'closed') {
      throw new Error(`結案 API 已成功，但重新載入結案詳情或處理歷程失敗：${detailError.value || '請稍後重試。'}`)
    }
    closeSuccess.value = '工單已成功結案，最新工單詳情與處理歷程已載入。'
  } catch (cause) {
    closeError.value = cause instanceof Error ? cause.message : '直接結案時發生錯誤，請稍後重試。'
  } finally {
    preserveSelectedTicketId.value = null
    closeLoading.value = false
  }
}

async function logout() {
  try {
    await logoutAdmin()
    await router.push('/admin/login')
  } catch (cause) {
    console.error('Unable to revoke the admin session:', cause)
    await router.push({ name: 'admin-login', query: { notice: 'logout-failed' } })
  }
}

function resetFilters() {
  search.value = ''
  statusFilter.value = ''
  issueFilter.value = ''
  priorityFilter.value = ''
  dateFrom.value = ''
  dateTo.value = ''
}

async function exportTicketsCsv() {
  if (exportingCsv.value || loadStatus.value !== 'ready') return
  if (!visibleTickets.value.length) {
    exportError.value = '沒有符合篩選條件的工單可匯出。'
    return
  }
  if (visibleTickets.value.length > 100) {
    exportError.value = 'n8n 每次最多匯出 100 筆工單，請縮小篩選範圍後再試。'
    return
  }

  exportingCsv.value = true
  exportError.value = ''
  await nextTick()
  try {
    const blob = await exportAdminTicketsCsv(visibleTickets.value.map((ticket) => ticket.id))
    downloadAdminTicketsCsv(blob, getAdminTicketsCsvFilename())
  } catch (cause) {
    exportError.value = cause instanceof Error ? cause.message : '匯出 CSV 失敗，請稍後重試。'
  } finally {
    exportingCsv.value = false
  }
}
</script>

<template>
  <div class="admin-dashboard" :class="{ 'is-sidebar-collapsed': sidebarCollapsed }">
    <AdminSidebar :open="sidebarOpen" :collapsed="sidebarCollapsed" @close="sidebarOpen = false" @logout="logout" @toggle="sidebarCollapsed = !sidebarCollapsed" @open-guide="showFlowGuide = true; sidebarOpen = false" />
    <div class="admin-dashboard-main">
      <header class="admin-topbar">
        <button class="admin-mobile-menu" type="button" aria-label="開啟導覽選單" @click="sidebarOpen = !sidebarOpen">☰</button>
        <RouterLink class="admin-topbar-brand" to="/admin/dashboard">
          <span class="admin-sidebar-logo" aria-hidden="true">❧</span>
          <span class="admin-topbar-brand-text">
            <strong>FreshCare</strong>
            <small>品質工單營運系統</small>
          </span>
        </RouterLink>
        <nav class="admin-breadcrumb" aria-label="頁面位置"><RouterLink to="/admin/dashboard">後台中心</RouterLink><span>›</span><strong>作業儀表板</strong></nav>
        <label class="admin-global-search"><span aria-hidden="true">⌕</span><input v-model="search" type="search" placeholder="搜尋工單編號 / 顧客 / 訂單..." aria-label="搜尋工單" /></label>
        <!-- <div class="admin-topbar-actions">
          <button type="button" aria-label="通知" disabled>♧<i></i></button>
          <button type="button" aria-label="說明" disabled>?</button>
        </div> -->
        <div class="admin-user"><span><strong>內部管理員</strong><small>客服營運部</small></span><img class="admin-avatar" src="/images/admin/admin-avatar.png" alt="管理員頭像" width="42" height="42" /></div>
        <button class="admin-topbar-logout" type="button" @click="logout">
           <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <path d="M16 17l5-5-5-5"/>
              <path d="M21 12H9"/>
            </svg>
          <span>登出</span>
        </button>
      </header>

      <main class="admin-dashboard-content">
        <section class="admin-kpis" aria-label="工單統計">
          <article class="admin-kpi-card" :class="{ 'is-selected': selectedKpi === 'total' }" role="button" tabindex="0" :aria-pressed="selectedKpi === 'total'" aria-label="顯示所有工單" @click="applyKpiFilter('', 'total')" @keydown.enter.prevent="applyKpiFilter('', 'total')" @keydown.space.prevent="applyKpiFilter('', 'total')">
            <header><span>✓　工單總數</span><b class="kpi-tag tag-success">總計</b></header>
            <div class="admin-kpi-value">{{ kpis.total }} <small>件</small></div>
            <footer><span></span><i><b :style="{ width: `${kpis.total ? 100 : 0}%` }"></b></i></footer>
          </article>
          <article class="admin-kpi-card" :class="{ 'is-selected': selectedKpi === 'pending' }" role="button" tabindex="0" :aria-pressed="selectedKpi === 'pending'" aria-label="篩選待處理工單" @click="applyKpiFilter('pending-group', 'pending')" @keydown.enter.prevent="applyKpiFilter('pending-group', 'pending')" @keydown.space.prevent="applyKpiFilter('pending-group', 'pending')">
            <header><span>◷　待處理工單</span><b class="kpi-tag tag-warning">已受理 ＋ 審核中</b></header>
            <div class="admin-kpi-value">{{ kpis.pending }} <small>件</small></div>
            <footer><span></span><i><b :style="{ width: `${kpis.total ? (kpis.pending / kpis.total) * 100 : 0}%` }"></b></i></footer>
          </article>
          <article class="admin-kpi-card" :class="{ 'is-selected': selectedKpi === 'completed' }" role="button" tabindex="0" :aria-pressed="selectedKpi === 'completed'" aria-label="篩選已完成處理工單" @click="applyKpiFilter('completed-group', 'completed')" @keydown.enter.prevent="applyKpiFilter('completed-group', 'completed')" @keydown.space.prevent="applyKpiFilter('completed-group', 'completed')">
            <header><span>⌛　已完成處理工單</span><b class="kpi-tag tag-neutral">已分派 ＋ 待補件 ＋ 已結案</b></header>
            <div class="admin-kpi-value">{{ kpis.completed }} <small>件</small></div>
            <footer><span></span><i><b :style="{ width: `${kpis.total ? (kpis.completed / kpis.total) * 100 : 0}%` }"></b></i></footer>
          </article>
          <article class="admin-kpi-card"  role="text" tabindex="0" :aria-pressed="selectedKpi === 'completionRate'" aria-label="依處理完成率篩選已完成處理工單" >
            <header><span>▤　處理完成率</span><b class="kpi-tag tag-neutral">完成比例</b></header>
            <div class="admin-kpi-value">{{ kpis.completionRate }}%</div>
            <footer><span></span><i><b :style="{ width: `${kpis.completionRate}%` }"></b></i></footer>
          </article>
        </section>

        <section class="admin-filters" aria-label="工單篩選">
          <label class="admin-filter-search"><span aria-hidden="true">⌕</span><input v-model="search" type="search" placeholder="搜尋工單編號" aria-label="搜尋工單編號、顧客姓名或訂單號" /></label>
          <AdminFilterDropdown v-model="statusFilter" label="工單狀態" :options="statusFilterOptions" :model-value-label="statusFilterLabel" />
          <AdminFilterDropdown v-model="issueFilter" label="問題類型" :options="issueFilterOptions" />
          <AdminFilterDropdown v-model="priorityFilter" label="工單優先級" :options="priorityFilterOptions" />
          <label class="admin-date-filter"><span>建立日期</span><input v-model="dateFrom" type="date" aria-label="建立日期起" /><span aria-hidden="true">至</span><input v-model="dateTo" type="date" aria-label="建立日期迄" /></label>
          <button v-if="hasFilters" class="admin-reset-filters" type="button" @click="resetFilters">清除篩選</button>
          <button
            class="admin-export-button"
            type="button"
            :disabled="!visibleTickets.length || loadStatus !== 'ready' || exportingCsv"
            :aria-busy="exportingCsv"
            @click="exportTicketsCsv"
          >{{ exportingCsv ? '◌　匯出中…' : '⇩　匯出 CSV' }}</button>
          <span v-if="loadStatus === 'ready' && !visibleTickets.length" class="admin-export-error" role="status">沒有符合篩選條件的工單可匯出。</span>
          <span v-if="exportError" class="admin-export-error" role="alert">{{ exportError }}</span>
        </section>

        <section class="admin-workspace">
          <AdminTicketQueue
            :tickets="visibleTickets"
            :selected-ticket-id="selectedTicketId ?? ''"
            :total-tickets="tickets.length"
            :load-status="loadStatus"
            :load-error="loadError"
            :show-refresh="adminTicketsMode === 'api'"
            @select="selectedTicketId = $event"
            @refresh="loadTickets"
          />
          <AdminTicketDetails
            :ticket="selectedTicket"
            :detail-status="detailStatus"
            :detail-error="detailError"
            :detail-warnings="detailWarnings"
            :review-loading="reviewLoading"
            :review-error="reviewError"
            :assign-loading="assignLoading"
            :assign-error="assignError"
            :assign-success="assignSuccess"
            :supplement-loading="supplementLoading"
            :supplement-error="supplementError"
            :supplement-success="supplementSuccess"
            :close-loading="closeLoading"
            :close-error="closeError"
            :close-success="closeSuccess"
            @retry="retrySelectedDetail"
            @start-review="beginTicketReview"
            @assign-ticket="assignSelectedTicket"
            @request-supplement="requestTicketSupplement"
            @close-ticket="closeSelectedTicket"
          />
        </section>
      </main>
    </div>

    <!-- 工單流程說明 Modal -->
    <AdminFlowGuideModal
      :open="showFlowGuide"
      @close="showFlowGuide = false"
    />
  </div>
</template>
