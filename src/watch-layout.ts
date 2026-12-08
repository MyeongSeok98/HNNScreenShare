export type LayoutMode = 'grid' | 'focus' | 'theater'

export type WatchLayout = {
  mode: LayoutMode
  selected: string[]
  pinned: string | null
  secondary: string | null
}

export type WatchAction =
  | { type: 'mode', mode: LayoutMode }
  | { type: 'toggle' | 'pin', id: string }
  | { type: 'available', ids: string[] }
  | { type: 'cycle' }

export const initialWatchLayout: WatchLayout = {
  mode: 'grid', selected: [], pinned: null, secondary: null,
}

export function visibleScreens(layout: WatchLayout): string[] {
  const main = layout.pinned ?? layout.selected[0]
  if (!main) return []
  const others = layout.selected.filter(id => id !== main)
  if (layout.mode !== 'theater') return [main, ...others]
  const small = others.includes(layout.secondary ?? '') ? layout.secondary! : others[0]
  return small ? [main, small] : [main]
}

function withSelection(layout: WatchLayout, selected: string[]): WatchLayout {
  return {
    ...layout, selected,
    pinned: selected.includes(layout.pinned ?? '') ? layout.pinned : null,
    secondary: selected.includes(layout.secondary ?? '') ? layout.secondary : null,
  }
}

export function updateWatchLayout(layout: WatchLayout, action: WatchAction): WatchLayout {
  switch (action.type) {
    case 'mode':
      return action.mode === layout.mode ? layout : { ...layout, mode: action.mode }
    case 'toggle':
      return withSelection(layout, layout.selected.includes(action.id)
        ? layout.selected.filter(id => id !== action.id) : [...layout.selected, action.id])
    case 'available': {
      const available = new Set(action.ids)
      const selected = layout.selected.filter(id => available.has(id))
      return selected.length === layout.selected.length ? layout : withSelection(layout, selected)
    }
    case 'pin': {
      if (!layout.selected.includes(action.id)) return layout
      if (layout.pinned === action.id) return { ...layout, pinned: null }
      const oldMain = visibleScreens(layout)[0]
      return { ...layout, pinned: action.id, secondary: oldMain !== action.id ? oldMain : layout.secondary }
    }
    case 'cycle': {
      const [main, small] = visibleScreens(layout)
      if (layout.mode !== 'theater' || !small) return layout
      const others = layout.selected.filter(id => id !== main)
      const next = others[(others.indexOf(small) + 1) % others.length]
      return next === small ? layout : { ...layout, secondary: next }
    }
  }
}
