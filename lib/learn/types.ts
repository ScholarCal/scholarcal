/** A real ScholarCal screen with invented data. Numbers in the picture match the caption. */
export type LessonShot = { src: string, width: number, height: number, alt: string, caption: string }

export type Lesson = {
  slug: string
  kind: 'article' | 'guide'
  title: string
  /** Also the search result snippet: at most 170 characters. */
  description: string
  intro: string
  sections: { title: string, body: string, prompt?: string, shot?: LessonShot }[]
  links: { label: string, href: string }[]
}

export type LessonPreview = Pick<Lesson, 'slug' | 'kind' | 'title' | 'description'> & {
  /** null: no artwork yet, the card draws its own cover. */
  image: string | null
  minutes: number
  keywords: string
}
