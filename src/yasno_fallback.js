// Резервне заповнення планових графіків із сайтів ДТЕК, коли Yasno API
// переходить у статус EmergencyShutdowns (віддає порожні slots: []) або недоступний.
//
// - Для м. Київ (kyiv): сайт ДТЕК Київські електромережі (dtek-kem.com.ua/ua/shutdowns,
//   POST /ua/ajax getHomeNum без поля city — повертає fact.data для всіх 60 черг).
// - Для м. Дніпро ДнЕМ (dnipro-dnem): вже зібраний графік dnipropetrovska-oblast
//   із сайту ДТЕК Дніпровські електромережі (dtek-dnem.com.ua, ті самі 18 черг).

import { mergeSchedules } from "./vinnytsia.js"

export const DTEK_KYIV_CITY_CONFIG = {
  id: "kyiv",
  url: "https://www.dtek-kem.com.ua/ua/shutdowns",
  noCity: true,
  street: "вул. Хрещатик",
  house: "25",
  maxRetries: 2,
}

export function countQueuesWithDate(schedule, dateStr) {
  if (!schedule || !dateStr) return 0
  let count = 0
  for (const days of Object.values(schedule)) {
    if (days && days[dateStr] && Object.keys(days[dateStr]).length === 48) {
      count++
    }
  }
  return count
}

export function isScheduleCompleteForDate(schedule, dateStr) {
  const queues = Object.keys(schedule || {})
  if (queues.length === 0) return false
  return countQueuesWithDate(schedule, dateStr) === queues.length
}

export function filterScheduleFromDate(schedule, minDate) {
  if (!schedule) return {}
  const filtered = {}
  for (const [queue, days] of Object.entries(schedule)) {
    for (const [date, slots] of Object.entries(days || {})) {
      if (minDate && date < minDate) continue
      if (slots && Object.keys(slots).length === 48) {
        filtered[queue] ||= {}
        filtered[queue][date] = slots
      }
    }
  }
  return filtered
}

function countTotalQueueDays(schedule) {
  let total = 0
  for (const days of Object.values(schedule || {})) {
    for (const slots of Object.values(days || {})) {
      if (slots && Object.keys(slots).length === 48) total++
    }
  }
  return total
}

export async function applyYasnoDtekFallback({
  label,
  yasnoRaw,
  yasnoResult,
  today,
  tomorrow,
  getFallback,
}) {
  let schedule = yasnoResult?.schedule || {}
  let emergency = Boolean(yasnoResult?.emergency)

  const needsFallback = !yasnoRaw || emergency || !isScheduleCompleteForDate(schedule, today)
  if (!needsFallback || typeof getFallback !== "function") {
    return { schedule, emergency, usedFallback: false }
  }

  const fb = await getFallback()
  if (!fb || !fb.schedule || Object.keys(fb.schedule).length === 0) {
    console.warn(`⚠️ Yasno ${label}: DTEK fallback returned no schedule`)
    return { schedule, emergency, usedFallback: false }
  }

  const cleanFb = filterScheduleFromDate(fb.schedule, today)
  const beforeDays = countTotalQueueDays(schedule)
  const beforeToday = countQueuesWithDate(schedule, today)
  const beforeTomorrow = tomorrow ? countQueuesWithDate(schedule, tomorrow) : 0

  const merged = mergeSchedules(schedule, cleanFb)
  if (!yasnoRaw && fb.emergency) {
    emergency = true
  }

  const afterDays = countTotalQueueDays(merged)
  const afterToday = countQueuesWithDate(merged, today)
  const afterTomorrow = tomorrow ? countQueuesWithDate(merged, tomorrow) : 0
  const usedFallback = afterDays > beforeDays

  console.log(
    `ℹ️ Yasno ${label} DTEK fallback (${fb.source || "DTEK"}): today ${beforeToday}->${afterToday}, tomorrow ${beforeTomorrow}->${afterTomorrow} queues (Emergency: ${emergency})`
  )

  return { schedule: merged, emergency, usedFallback }
}
