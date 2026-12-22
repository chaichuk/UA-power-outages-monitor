// Вінницька область: графік черг із публічних Telegram-каналів Вінницяобленерго.
//
// Канали: https://t.me/voe_turn_<група>_<підгрупа> (12 черг). Публічна передпоказ-сторінка
// t.me/s/<канал> віддає HTML без входу. Повідомлення мають вигляд:
//   🔖 Графік відключень на сьогодні оновлено, 22.12.2026 (Вівторок), черга 2.1:
//   ▪️08:00 - 10:00 (2 год.)
//   ▪️12:00 - 16:00 (4 год.)
// або
//   🔖 Графік відключень на сьогодні оновлено, 22.12.2026 (Вівторок), черга 2.1:
//       - інформація відсутня
//
// Канал публікує лише день, що настав (перша публікація після опівночі), тому графік
// на завтра з нього не береться.
//
// Модуль не має залежностей: тільки fetch + регулярні вирази.

export const VINNYTSIA_TG_QUEUES = ["1.1", "1.2", "2.1", "2.2", "3.1", "3.2", "4.1", "4.2", "5.1", "5.2", "6.1", "6.2"]

export function vinnytsiaChannelUrl(queue) {
  return `https://t.me/s/voe_turn_${queue.replace(".", "_")}`
}

const DATE_RE = /(\d{2})\.(\d{2})\.(\d{4})/
const RANGE_RE = /(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})/g
const TIME_RE = /<time datetime="([^"]+)"/
const TEXT_RE = /class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/

function decodeHtml(s) {
  return s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
}

/** Розбір HTML передпоказу каналу -> [{ posted, date, slots }], у хронологічному порядку. */
export function parseChannelHtml(html) {
  const posts = []
  const chunks = html.split('class="tgme_widget_message_wrap')
  for (const chunk of chunks.slice(1)) {
    const textMatch = TEXT_RE.exec(chunk)
    if (!textMatch) continue
    const text = decodeHtml(textMatch[1])
    const dateMatch = DATE_RE.exec(text)
    if (!dateMatch) continue
    const posted = (TIME_RE.exec(chunk) || [])[1] || null
    const date = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`
    posts.push({ posted, date, slots: textToSlots(text) })
  }
  return posts
}

/**
 * Текст повідомлення -> 48 півгодинних слотів (1 = світло є, 2 = світла немає)
 * або null, коли графіку немає ("інформація відсутня" / не розпізнано).
 */
export function textToSlots(text) {
  if (/інформація відсутня/i.test(text)) return null
  const slots = new Array(48).fill(1)
  let found = false
  for (const m of text.matchAll(RANGE_RE)) {
    const start = Number(m[1]) * 2 + (Number(m[2]) >= 30 ? 1 : 0)
    const end = Number(m[3]) * 2 + (Number(m[4]) >= 30 ? 1 : 0)
    if (end <= start) continue
    found = true
    for (let i = start; i < Math.min(end, 48); i++) slots[i] = 2
  }
  return found ? slots : null
}

function toHalfHours(slots) {
  const day = {}
  for (let i = 0; i < 48; i++) {
    day[`${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 === 0 ? "00" : "30"}`] = slots[i]
  }
  return day
}

/**
 * Опитує 12 каналів і повертає { schedule, fetched }:
 *   schedule — { "1.1": { "2026-12-22": { "00:00": 1, ... } } } у форматі решти регіонів;
 *   fetched  — скільки каналів вдалося прочитати (0..12).
 * Для кожної дати береться останнє повідомлення в каналі.
 */
export async function getVinnytsiaTelegramSchedule({ fetchImpl = fetch, queues = VINNYTSIA_TG_QUEUES, delay = () => {}, today = null } = {}) {
  // Беремо лише сьогодні й майбутнє: сервер визначає «сьогодні» за найстаршою датою в даних.
  const minDate = today || new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Kyiv" })
  const schedule = {}
  let fetched = 0
  for (const queue of queues) {
    let html
    try {
      const res = await fetchImpl(vinnytsiaChannelUrl(queue), {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", Accept: "text/html" },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      html = await res.text()
    } catch (e) {
      console.warn(`⚠️ Vinnytsia Telegram ${queue}: ${e.message}`)
      continue
    }
    await delay()
    const posts = parseChannelHtml(html)
    if (posts.length === 0) {
      console.warn(`⚠️ Vinnytsia Telegram ${queue}: не знайдено повідомлень з графіком`)
      continue
    }
    fetched++
    const latestByDate = {}
    for (const post of posts) latestByDate[post.date] = post
    for (const [date, post] of Object.entries(latestByDate)) {
      if (!post.slots || date < minDate) continue
      if (!schedule[queue]) schedule[queue] = {}
      schedule[queue][date] = toHalfHours(post.slots)
    }
  }
  return { schedule, fetched }
}

/** Доповнює telegraph-графік днями/чергами, яких у ньому немає, даними з іншого джерела. */
export function mergeSchedules(primary, secondary) {
  const merged = {}
  for (const source of [secondary, primary]) {
    for (const [queue, days] of Object.entries(source || {})) {
      merged[queue] ||= {}
      for (const [date, slots] of Object.entries(days)) {
        if (slots && Object.keys(slots).length === 48) merged[queue][date] = slots
      }
    }
  }
  return merged
}
