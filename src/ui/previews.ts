/** Pictures of the tables, for choosing one. `npm run previews` takes them again after a change. */
import type { ThemeId } from '../themes'
import { h } from './dom'

const files = import.meta.glob<string>('./previews/*.webp', { eager: true, import: 'default', query: '?url' })

export const tablePicture = (theme: ThemeId): HTMLElement =>
  h('img', { src: files[`./previews/${theme}.webp`], alt: '', width: 320, height: 200, draggable: 'false' })
