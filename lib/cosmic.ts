import { createBucketClient } from "@cosmicjs/sdk"
import { unstable_cache } from "next/cache"
import type {
  AlbumRate,
  AlbumReview,
  HomepageArticle,
  Image as CosmicImage,
} from "./types"

// These should match your Cosmic object type slugs used in API queries.
// Keep env-configurable to avoid casing/slug mismatch.
const ALBUM_RATE_TYPE = process.env.COSMIC_TYPE_ALBUM_RATE ?? "albumrates"
const ALBUM_REVIEW_TYPE = process.env.COSMIC_TYPE_ALBUM_REVIEW ?? "albumreview"
const DEEP_DIVE_TYPE = process.env.COSMIC_TYPE_DEEP_DIVE ?? "deepdives"
const HOT_TOPIC_TYPE = process.env.COSMIC_TYPE_HOT_TOPIC ?? "hottopics"
const NARRATIVE_TYPE = process.env.COSMIC_TYPE_NARRATIVE ?? "narratives"
const OPINION_TYPE = process.env.COSMIC_TYPE_OPINION ?? "opinions"

// The type field on Cosmic objects can vary (e.g. "albumrate", "albumrates",
// "article" for rates; "albumreview", "albumreviews" for reviews) due to
// historical slug changes. These sets let us identify the article kind
// regardless of the exact value.
const ALBUM_RATE_TYPES = new Set(["albumrate", "albumrates", "article"])
const ALBUM_REVIEW_TYPES = new Set(["albumreview", "albumreviews"])
const DEEP_DIVE_TYPES = new Set(["deepdive", "deepdives"])
const HOT_TOPIC_TYPES = new Set(["hottopic", "hottopics"])
const NARRATIVE_TYPES = new Set(["narrative", "narratives"])
const OPINION_TYPES = new Set(["opinion", "opinions"])

// Shared cache tag for every Cosmic read. A single revalidateTag(COSMIC_TAG)
// call (from the /api/revalidate webhook) invalidates all Cosmic-backed data
// at once. The 1-hour revalidate is a safety net in case the webhook fails.
export const COSMIC_TAG = "cosmic-content"
const COSMIC_REVALIDATE_SECONDS = 60 * 60

export type CosmicArticle = AlbumRate | AlbumReview

type ArticleMetadata = {
  body?: string | null
  body_content?: string | null
  citation?: string | null
  publish_date?: string | null
  score?: {
    key?: string | null
    value?: string | null
  } | null
  tagline?: string | null
  writer?: string | null
  cover_image?: CosmicImage | null
}

type AccentStyle = {
  accentColor: string
  labelColor: string
  vinylLabel: string
}

const ARTICLE_LIST_LIMIT = 12

const SCORE_STYLES: Record<string, AccentStyle> = {
  trash: {
    accentColor: "#6b7280",
    labelColor: "#6b7280",
    vinylLabel: "TRS",
  },
  skip: {
    accentColor: "#8b1a00",
    labelColor: "#8b1a00",
    vinylLabel: "SKP",
  },
  rent: {
    accentColor: "#1d3f8a",
    labelColor: "#1d3f8a",
    vinylLabel: "RNT",
  },
  buy: {
    accentColor: "#1a6b3c",
    labelColor: "#1a6b3c",
    vinylLabel: "BUY",
  },
  crown: {
    accentColor: "#b8860b",
    labelColor: "#b8860b",
    vinylLabel: "CRN",
  },
}

const REVIEW_STYLE: AccentStyle = {
  accentColor: "#5c2d91",
  labelColor: "#5c2d91",
  vinylLabel: "BMR",
}

// Used when an article has no cover image set in Cosmic. Lives in /public.
// The space in the filename is URL-encoded so Next.js Image accepts it.
const FALLBACK_COVER_URL = "/BMR%20STICKER.png"

// Category assignments for articles. Maps slug → page category so each
// subpage shows different content. Articles not listed here appear on all pages.
export type ArticleCategory = "deepdive" | "narratives" | "hottopics" | "opinions"

const ARTICLE_CATEGORIES: Record<string, ArticleCategory> = {
  "everything-in-its-right-place-and-time-radiohead-before-and-after-2000": "deepdive",
  "jim-legxacy-the-new-david-bowie": "deepdive",
  "an-ode-to-a-place": "narratives",
  "what-was-that": "narratives",
  "bmrs-music-of-2025": "hottopics",
  "spring-weekend-listicle": "hottopics",
  "through-the-wall": "opinions",
}

let cosmicClient: ReturnType<typeof createBucketClient> | null = null

function getCosmicClient() {
  if (!cosmicClient) {
    const bucketSlug = process.env.COSMIC_BUCKET_SLUG
    const readKey = process.env.COSMIC_READ_KEY

    if (!bucketSlug || !readKey) {
      throw new Error("Missing COSMIC_BUCKET_SLUG or COSMIC_READ_KEY")
    }

    cosmicClient = createBucketClient({
      bucketSlug,
      readKey,
    })
  }

  return cosmicClient
}

export function isAlbumRate(article: CosmicArticle): article is AlbumRate {
  return ALBUM_RATE_TYPES.has(article.type)
}

export function isAlbumReview(article: CosmicArticle): article is AlbumReview {
  return ALBUM_REVIEW_TYPES.has(article.type)
}

export function isDeepDive(article: CosmicArticle): boolean {
  return DEEP_DIVE_TYPES.has(article.type)
}

export function isHotTopic(article: CosmicArticle): boolean {
  return HOT_TOPIC_TYPES.has(article.type)
}

export function isNarrative(article: CosmicArticle): boolean {
  return NARRATIVE_TYPES.has(article.type)
}

export function isOpinion(article: CosmicArticle): boolean {
  return OPINION_TYPES.has(article.type)
}

function getArticleMetadata(article: CosmicArticle): ArticleMetadata {
  return (article.metadata ?? {}) as ArticleMetadata
}

async function findOneByTypeAndSlug<T>(type: string, slug: string): Promise<T | null> {
  try {
    const { object } = await getCosmicClient().objects
      .findOne({
        type,
        slug,
      })
      .depth(1)

    return (object as T) ?? null
  } catch {
    return null
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value)
}

function convertPlainTextToHtml(value: string): string {
  return value
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br />")}</p>`)
    .join("")
}

export async function getAlbumRateBySlug(slug: string): Promise<AlbumRate | null> {
  return findOneByTypeAndSlug<AlbumRate>(ALBUM_RATE_TYPE, slug)
}

export async function getAlbumReviewBySlug(slug: string): Promise<AlbumReview | null> {
  return findOneByTypeAndSlug<AlbumReview>(ALBUM_REVIEW_TYPE, slug)
}

async function findArticleBySlug(slug: string): Promise<CosmicArticle | null> {
  try {
    const { object } = await getCosmicClient().objects
      .findOne({
        slug,
      })
      .status("any")
      .depth(1)

    const article = (object as CosmicArticle | null) ?? null

    if (!article) {
      return null
    }

    if (!isAlbumRate(article) && !isAlbumReview(article) && !isDeepDive(article) && !isHotTopic(article) && !isNarrative(article) && !isOpinion(article)) {
      return null
    }

    return article
  } catch {
    return null
  }
}

export const getArticleBySlug = unstable_cache(
  async (slug: string) => findArticleBySlug(slug),
  ["cosmic-article-by-slug"],
  { revalidate: COSMIC_REVALIDATE_SECONDS, tags: [COSMIC_TAG] },
)

// Album reviews are stored as HTML, but deep dives, narratives, opinions and
// hot topics are stored as Markdown, so anything that isn't an album rate is
// sniffed rather than assumed to be HTML.
export function getArticleBodyFormat(article: CosmicArticle): "markdown" | "html" {
  if (isAlbumRate(article)) return "markdown"
  return looksLikeHtml(getArticleBodyContent(article)) ? "html" : "markdown"
}

export function getArticleBodyContent(article: CosmicArticle): string {
  const metadata = getArticleMetadata(article)
  return metadata.body?.trim() || metadata.body_content?.trim() || ""
}

export function getArticleBodyHtml(article: CosmicArticle): string {
  const body = getArticleBodyContent(article)
  if (!body) return ""
  if (getArticleBodyFormat(article) === "html" || looksLikeHtml(body)) return body
  return convertPlainTextToHtml(body)
}

export function getArticleWriter(article: CosmicArticle): string | null {
  const writer = getArticleMetadata(article).writer?.trim()
  return writer || null
}

export function getArticleCoverImage(article: CosmicArticle): CosmicImage | null {
  return getArticleMetadata(article).cover_image ?? null
}

export function getArticleTypeLabel(article: CosmicArticle): string {
  if (isAlbumRate(article)) {
    return "Album Rate"
  }

  if (isAlbumReview(article)) {
    return "Album Review"
  }

  if (isDeepDive(article)) {
    return "Deep Dive"
  }

  if (isHotTopic(article)) {
    return "Hot Topic"
  }

  if (isNarrative(article)) {
    return "Narrative"
  }

  if (isOpinion(article)) {
    return "Opinion"
  }

  return "Article"
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  sbquo: "‚",
  bdquo: "„",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  deg: "°",
  prime: "′",
  Prime: "″",
}

function decodeHtmlEntitiesOnce(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, entity: string) => {
    if (entity[0] === "#") {
      const codePoint =
        entity[1] === "x" || entity[1] === "X"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10)
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint)
        } catch {
          return match
        }
      }
      return match
    }
    return NAMED_HTML_ENTITIES[entity] ?? match
  })
}

// CMS content is sometimes double- or triple-encoded (e.g. "&amp;rsquo;" must
// decode to "'" via two passes). Loop until the string stops changing, with a
// safety cap so we can't spin on pathological input.
export function decodeHtmlEntities(value: string): string {
  let current = value
  for (let i = 0; i < 4; i++) {
    const next = decodeHtmlEntitiesOnce(current)
    if (next === current) return next
    current = next
  }
  return current
}

function toPreviewText(value: string): string {
  // Decode first so encoded tags (e.g. "&lt;sup&gt;") become real tags that
  // stripHtml can remove, then strip, then decode any entities the strip
  // exposed. Previews are plain text — no HTML should reach the renderer.
  const decoded = decodeHtmlEntities(value)
  const stripped = stripHtml(decoded)
  return decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim()
}

function getArticleSummary(article: CosmicArticle): string {
  const metadata = getArticleMetadata(article)

  if (metadata.tagline?.trim()) {
    return toPreviewText(metadata.tagline)
  }

  const body = getArticleBodyContent(article)
  if (!body) {
    return ""
  }

  const preview = toPreviewText(body)
  if (preview.length <= 220) {
    return preview
  }

  // Back up to the last space so the preview ends on a whole word. A single
  // word longer than the limit has no space to back up to, so cut it as-is.
  const cut = preview.slice(0, 221)
  const lastSpace = cut.lastIndexOf(" ")
  const trimmed = lastSpace > 0 ? cut.slice(0, lastSpace) : cut.slice(0, 220)
  return `${trimmed.replace(/[\s.,;:!?—–-]+$/, "")}…`
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value?.trim()) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

// Editors sometimes enter a publish_date without a year (e.g. "12/19"), which
// JavaScript silently parses as 2001 and sorts to the bottom. Only trust
// publish_date when it contains a 4-digit year and parses; otherwise fall back
// to Cosmic's own published_at / created_at timestamps.
function getArticleDate(article: CosmicArticle): Date | null {
  const publishDate = getArticleMetadata(article).publish_date
  if (publishDate && /\b\d{4}\b/.test(publishDate)) {
    const parsed = parseDate(publishDate)
    if (parsed) return parsed
  }

  const timestamp = parseDate(article.published_at) ?? parseDate(article.created_at)
  return timestamp ? toNewYorkCalendarDate(timestamp) : null
}

// Cosmic timestamps are UTC, so an article created on the evening of Dec 19
// in Providence is stamped Dec 20. Snap to the New York calendar day (at UTC
// midnight, matching how dates are displayed) so the shown date is the local one.
function toNewYorkCalendarDate(timestamp: Date): Date {
  const ymd = timestamp.toLocaleDateString("en-CA", { timeZone: "America/New_York" })
  return new Date(`${ymd}T00:00:00Z`)
}

function getArticlePublishedYear(article: CosmicArticle): string {
  const date = getArticleDate(article)
  return date ? String(date.getUTCFullYear()) : "Draft"
}

export function getArticlePublishedDateDisplay(article: CosmicArticle): string | null {
  const date = getArticleDate(article)
  if (!date) return null

  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  })
}

function getArticlePublishedSortValue(article: CosmicArticle): number {
  return getArticleDate(article)?.getTime() ?? 0
}

function getArticleRatingLabel(article: CosmicArticle): string | null {
  if (isAlbumRate(article)) {
    const metadata = getArticleMetadata(article)
    return metadata.score?.value ?? null
  }

  return "Read it"
}

function getArticleAccentStyle(article: CosmicArticle): AccentStyle {
  if (isAlbumRate(article)) {
    const metadata = getArticleMetadata(article)
    const scoreKey = metadata.score?.key ?? ""
    return SCORE_STYLES[scoreKey] ?? REVIEW_STYLE
  }

  return REVIEW_STYLE
}

function getArticlePrimaryLine(article: CosmicArticle): string {
  return getArticleWriter(article) ?? "Brown Music Review"
}

export function getArticleCoverImageUrl(article: CosmicArticle): string {
  const coverImage = getArticleCoverImage(article)
  return coverImage?.imgix_url ?? coverImage?.url ?? FALLBACK_COVER_URL
}

async function getArticlesByType<T extends CosmicArticle>(
  type: string,
  limit: number,
): Promise<T[]> {
  try {
    const { objects } = await getCosmicClient().objects
      .find({ type })
      .status("any")
      .limit(limit)

    return (objects as T[]) ?? []
  } catch {
    return []
  }
}

function normalizeHomepageArticle(article: CosmicArticle): HomepageArticle {
  const style = getArticleAccentStyle(article)

  return {
    id: article.id,
    slug: article.slug,
    href: `/reviews/${article.slug}`,
    title: article.title,
    artist: getArticlePrimaryLine(article),
    reviewer: getArticlePrimaryLine(article),
    year: getArticlePublishedYear(article),
    genre: getArticleTypeLabel(article),
    summary: getArticleSummary(article),
    typeLabel: getArticleTypeLabel(article),
    coverImage: getArticleCoverImageUrl(article),
    ratingLabel: getArticleRatingLabel(article),
    accentColor: style.accentColor,
    labelColor: style.labelColor,
    vinylLabel: style.vinylLabel,
  }
}

function hasBodyContent(article: CosmicArticle): boolean {
  const metadata = getArticleMetadata(article)
  return !!((metadata.body || "").trim() || (metadata.body_content || "").trim())
}

async function loadAllCosmicArticles(limit: number): Promise<CosmicArticle[]> {
  const [albumRates, albumReviews, deepDives, hotTopics, narratives, opinions] = await Promise.all([
    getArticlesByType<AlbumRate>(ALBUM_RATE_TYPE, limit),
    getArticlesByType<AlbumReview>(ALBUM_REVIEW_TYPE, limit),
    getArticlesByType<AlbumReview>(DEEP_DIVE_TYPE, limit),
    getArticlesByType<AlbumReview>(HOT_TOPIC_TYPE, limit),
    getArticlesByType<AlbumReview>(NARRATIVE_TYPE, limit),
    getArticlesByType<AlbumReview>(OPINION_TYPE, limit),
  ])

  return [...albumRates, ...albumReviews, ...deepDives, ...hotTopics, ...narratives, ...opinions]
    .filter(hasBodyContent)
    .sort((left, right) => getArticlePublishedSortValue(right) - getArticlePublishedSortValue(left))
}

async function loadHomepageArticles(limit: number): Promise<HomepageArticle[]> {
  const articles = await loadAllCosmicArticles(limit)
  return articles.slice(0, limit).map(normalizeHomepageArticle)
}

export const getHomepageArticles = unstable_cache(
  async (limit: number = ARTICLE_LIST_LIMIT) => loadHomepageArticles(limit),
  ["cosmic-homepage-articles-v3"],
  { revalidate: COSMIC_REVALIDATE_SECONDS, tags: [COSMIC_TAG] },
)

async function loadAllArticles(limit: number): Promise<HomepageArticle[]> {
  const articles = await loadAllCosmicArticles(limit)
  return articles.slice(0, limit).map(normalizeHomepageArticle)
}

export const getAllArticles = unstable_cache(
  async (limit: number = 50) => loadAllArticles(limit),
  ["cosmic-all-articles-v3"],
  { revalidate: COSMIC_REVALIDATE_SECONDS, tags: [COSMIC_TAG] },
)

async function loadArticlesByCategory(
  category: ArticleCategory,
  limit: number,
): Promise<HomepageArticle[]> {
  const articles = await loadAllCosmicArticles(limit)
  const filtered = articles.filter((a) => {
    const cat = isDeepDive(a) ? "deepdive"
      : isHotTopic(a) ? "hottopics"
      : isNarrative(a) ? "narratives"
      : isOpinion(a) ? "opinions"
      : ARTICLE_CATEGORIES[a.slug]
    return cat === category
  })
  return filtered.slice(0, limit).map(normalizeHomepageArticle)
}

export const getArticlesByCategory = unstable_cache(
  async (category: ArticleCategory, limit: number = 50) =>
    loadArticlesByCategory(category, limit),
  ["cosmic-articles-by-category-v3"],
  { revalidate: COSMIC_REVALIDATE_SECONDS, tags: [COSMIC_TAG] },
)
